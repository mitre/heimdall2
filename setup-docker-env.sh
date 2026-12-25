#!/bin/bash

# The file that this script writes.
ENV_FILE=.env

# --- The keys of the env file: start ---
# The assignment lines of exactly this key, each with its line number. A
# comment that names the key, a longer key name that contains it, and the
# same name in small letters are not the key. A line can start with spaces or
# with "export".
key_lines() {
	local key=$1
	grep -nE "^[[:space:]]*(export[[:space:]]+)?$key=" "$ENV_FILE"
}

# True when the file has an assignment line of the key.
has_key() {
	local key=$1
	key_lines "$key" > /dev/null
}

# True when the key has no value. The last line of a key is the one that
# counts, as for the application and for a shell that reads the file. No
# value is: nothing, spaces, or quotes with nothing or spaces in them. A
# comment after it (from a number sign to the end of the line) is not a value.
has_no_value() {
	local key=$1
	local line empty
	line=$(key_lines "$key" | tail -n 1)
	empty="^[0-9]+:[[:space:]]*(export[[:space:]]+)?$key=[[:space:]]*(\"[[:space:]]*\"|'[[:space:]]*')?[[:space:]]*(#.*)?\$"
	[[ $line =~ $empty ]]
}

# True when a secret must be generated for the key: the key is not in the
# file, or it is there with no value.
needs_a_secret() {
	local key=$1
	! has_key "$key" || has_no_value "$key"
}

# Puts a line in the file: in place of the line with the given number, or at
# the end of the file for number 0 (after a line break when the last line of
# the file has none). The file is not changed in place: a new file is made
# beside it, with its permissions, and put in its place when it is complete.
# When that fails, the file is as it was and the status is 1. The line is
# written by the shell itself (it can be a secret): it is not given to
# another program as an argument, because the arguments of a program are in
# the process list for every user of the machine. ">|" writes the new file
# also when the shell of the person has noclobber on.
put_line() { # line number or 0, line
	local number=$1
	local new_line=$2
	local line count=0 content="" new_file
	while IFS= read -r line || [[ -n $line ]]; do
		count=$((count + 1))
		if [[ $count -eq $number ]]; then
			line=$new_line
		fi
		content+="$line"$'\n'
	done < "$ENV_FILE"
	if [[ $number -eq 0 ]]; then
		content+="$new_line"$'\n'
	fi
	if new_file=$(mktemp "$ENV_FILE.XXXXXX" 2>/dev/null); then
		if cp -p "$ENV_FILE" "$new_file" && printf '%s' "$content" >| "$new_file" && mv -f "$new_file" "$ENV_FILE"; then
			return 0
		fi
		rm -f "$new_file"
	fi
	echo "The file $ENV_FILE could not be written." >&2
	return 1
}

# Adds a line at the end of the file.
add_line() {
	local new_line=$1
	put_line 0 "$new_line"
}

# A number of random bytes in hex, from openssl. Gives an error and no value
# when openssl fails or gives another number of characters.
random_hex() {
	local bytes=$1
	local value
	value=$(openssl rand -hex "$bytes") || value=""
	if [[ ! $value =~ ^[0-9a-f]+$ ]] || [[ ${#value} -ne $((bytes * 2)) ]]; then
		echo "openssl gave no random value of $bytes bytes, so no secret was written. Check that this works: openssl rand -hex $bytes" >&2
		return 1
	fi
	printf '%s' "$value"
}

# Writes a generated secret for a key: as a new line, or in place of the last
# line of the key when the key is in the file with no value. It gives status
# 1, and changes nothing, when no value can be generated or the file cannot
# be written: the caller ends the script. The function itself does not end
# the shell, because the dev script runs inside the shell of the person.
write_secret() { # key, number of bytes
	local key=$1
	local bytes=$2
	local value number
	value=$(random_hex "$bytes") || return 1
	number=$(key_lines "$key" | tail -n 1 | cut -d: -f1)
	if put_line "${number:-0}" "$key=$value"; then
		return 0
	fi
	echo "No secret was written for $key." >&2
	return 1
}
# --- The keys of the env file: end ---

if [ -f .env ]; then
	echo ".env already exists, if you would like to regenerate your secrets, please delete this file and re-run the script. WARNING: Re-running this script will cause the database password to be reset within the .env file, but the database will still be expecting the old password.  If this happens, you can 1) change DATABASE_PASSWORD in the .env file back to the old password, 2) connect to the database directly and reset the password to the newly generated one, or 3) remove the 'data/' folder (which will delete all data)."
	
else
	echo ".env does not exist, creating..."
	(umask 066; touch .env)
fi

# A DATABASE_PASSWORD line with no value is kept: the database expects the
# password that it was made with.
if ! has_key "DATABASE_PASSWORD"; then
	echo ".env does not contain DATABASE_PASSWORD, generating secret..."
	write_secret "DATABASE_PASSWORD" 33 || exit 1
fi

if ! has_key "JWT_EXPIRE_TIME"; then
	read -p 'Enter JWT_EXPIRE_TIME ex. 1d or 25m: ' expire
	add_line "JWT_EXPIRE_TIME=$expire"
fi

if needs_a_secret "JWT_SECRET"; then
	write_secret "JWT_SECRET" 64 || exit 1
fi

if needs_a_secret "SESSION_SECRET"; then
	write_secret "SESSION_SECRET" 64 || exit 1
fi

# An API_KEY_SECRET line with no value is kept: it turns API keys off.
if ! has_key "API_KEY_SECRET"; then
	read -p ".env does not contain API_KEY_SECRET, would you like to enable API Keys? [Y/n]" -n 1 -r
	echo ""
	# An empty answer (Enter, also the one of a Windows terminal, or a space)
	# takes the default that the prompt shows: yes.
	REPLY=${REPLY//[[:space:]]/}
	if [[ -z $REPLY || $REPLY =~ ^[Yy]$ ]]
	then
		write_secret "API_KEY_SECRET" 33 || exit 1
	fi
fi

if ! has_key "NGINX_HOST"; then
	echo ".env does not contain NGINX_HOST..."
	read -p 'Enter your FQDN/Hostname/IP Address: ' fqdn
	add_line "NGINX_HOST=$fqdn"
fi

if [ -f ./nginx/certs/ssl_certificate.crt ]; then
	echo "SSL Certificate already exists. if you would like to regenerate your certificates, please delete the files in ./nginx/certs/ and re-run this script."
else
	echo "SSL Certificate does not exist, creating self-signed certificate..."
	echo "Do not use a self-signed certificate in a production environment."
	echo
	echo "Generating certificate (Expires in 7 days)..."
	openssl req -newkey rsa:4096 \
							-x509 \
							-sha256 \
							-days 7 \
							-nodes \
							-out nginx/certs/ssl_certificate.crt \
							-keyout nginx/certs/ssl_certificate_key.key \
							-subj "/C=US/ST=SelfSigned/L=SelfSigned/O=SelfSigned/OU=SelfSigned"
fi

echo "Done"
