#!/bin/bash

# Function to display help information
function display_help() {
	echo "Usage: source ./setup-dev-env.sh [OPTION]"
	echo
	echo "Set up the development environment for the application."
	echo "This script checks for necessary environment variables and prompts the user to enter values for them if they are not set."
	echo "It also generates secrets for JWT and API keys, and creates a self-signed SSL certificate if one does not exist."
	echo
	echo "Options:"
	echo "  --help        Display this help message and exit"
	echo "  --regenerate  Unset environment variables and force the recreation of the .env file"
	return 0
}

# Check if the --help option was provided. Help ends here. When the script
# runs inside the shell of the person ("source"), it goes back to that shell
# with "return"; a script that is executed ends with "exit". The test in
# brackets tells the two apart: "return" is an error outside "source".
if [ "$1" = "--help" ]; then
	display_help
	if (return 0 2>/dev/null); then
		return 0
	else
		exit 0
	fi
fi

# Check if the script is being sourced or executed
if [ "$$" = "$PPID" ]; then
    echo "This script is being executed. Please source this script instead to ensure environment variables are set correctly in your shell."
    echo "Use: 'source ./setup-dev-env.sh' or '. ./setup-dev-env.sh'"
    exit 1
fi

# Define the path to the .env file
# This is where we will store our environment variables
ENV_FILE_PATH="apps/backend/.env"

# Define the environment variables that the script uses
ENV_VARS=("NODE_ENV" "DATABASE_USERNAME" "DATABASE_PASSWORD" "JWT_EXPIRE_TIME" "JWT_SECRET" "SESSION_SECRET" "API_KEY_SECRET" "NGINX_HOST")

# Check if the --regenerate option was provided
if [ "$1" = "--regenerate" ]; then
	echo "Regenerating .env file and unsetting environment variables..."
	rm -f $ENV_FILE_PATH
	for var in "${ENV_VARS[@]}"; do
		unset $var
	done
fi

# The file that the functions below read and write.
ENV_FILE=$ENV_FILE_PATH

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

# Function to check if a variable exists in the .env file
# Returns 1 if the variable does not exist, 0 otherwise
function check_env_var() {
	local key=$1
	has_key "$key"
}

# Function to ask for user input with a default value
# If the user does not provide any input, the default value is used
function ask_user_input() {
    local prompt=$1
    local key=$2
    local default=$3
    local answer
    echo -n "$prompt"
    read answer
    if [[ -z $answer ]]; then
        answer=$default
    fi
    add_line "$key=$answer"
}


# This script is used to set up the development environment for the application.
# It checks for necessary environment variables and prompts the user to enter values for them if they are not set.
# It also generates secrets for JWT and API keys, and creates a self-signed SSL certificate if one does not exist.

# Function to check if openssl is installed and install it if not
# OpenSSL is used to generate random secrets and to create a self-signed SSL certificate.
# The function first checks if openssl is installed by using the `command -v` command, which returns 0 if the command exists and 1 otherwise.
# If openssl is not installed, it attempts to install it using the appropriate package manager.
# If the package manager cannot be determined, it informs the user to install openssl manually and exits the script.
function check_and_install_openssl() {
	if ! command -v openssl &> /dev/null; then
		echo "openssl could not be found"
		echo "Attempting to install openssl..."
		if [[ "$OSTYPE" == "linux-gnu"* ]]; then
			# Assume Debian-based Linux if apt-get is available
			if command -v apt-get &> /dev/null; then
				sudo apt-get update
				sudo apt-get install -y openssl
			# Assume RHEL-based Linux if yum is available
			elif command -v yum &> /dev/null; then
				sudo yum install -y openssl
			else
				echo "Could not determine package manager. Please install openssl manually."
				exit 1
			fi
		elif [[ "$OSTYPE" == "darwin"* ]]; then
			# Assume MacOS
			if command -v brew &> /dev/null; then
				brew install openssl
			else
				echo "Homebrew is not installed. Please install openssl manually."
				exit 1
			fi
		else
			echo "Unsupported operating system. Please install openssl manually."
			exit 1
		fi
	fi
}

# Call the function to check and install openssl
check_and_install_openssl

# Function to generate a random secret
# The secret is added to the .env file, or written as the value of the key
# when the key is there with no value. It gives status 1 when no secret was
# written.
function generate_secret() {
	local key=$1
	local bytes=$2
	write_secret "$key" "$bytes"
}

# Check if .env file exists
# If it does not exist, create it
# If it does exist, inform the user that any unset environment variables will be filled with default values
if [ -f $ENV_FILE_PATH ]; then
	echo ".env already exists, so all unset environment variables will now be filled by default values. If you would like to completely regenerate your secrets, please delete this file and then re-run the script."
else
	echo ".env does not exist, creating..."
	(umask 066; touch $ENV_FILE_PATH)
fi

# Check for each environment variable and ask for user input if not found
# If the variable does not exist in the .env file, the user is asked to provide a value
# If the user does not provide a value, a default value is used
check_env_var "NODE_ENV" || add_line "NODE_ENV=development"
check_env_var "DATABASE_USERNAME" || ask_user_input "Enter DATABASE_USERNAME (leave blank to use default 'postgres'): " "DATABASE_USERNAME" "postgres"
check_env_var "DATABASE_PASSWORD" || ask_user_input 'Enter DATABASE_PASSWORD (leave blank to not set a password): ' "DATABASE_PASSWORD" ""
check_env_var "JWT_EXPIRE_TIME" || ask_user_input 'Enter JWT_EXPIRE_TIME ex. 1d or 25m (leave blank to use default '1d'): ' "JWT_EXPIRE_TIME" "1d"
# The two secrets below are also generated when their line has no value.
# A line with no value of another key is a choice and is kept: no database
# password, API keys off.
# A secret that cannot be generated or written ends the setup. The script
# runs inside the shell of the person ("source"), so it goes back to that
# shell with "return"; "exit" is for a script that is executed.
if needs_a_secret "JWT_SECRET"; then
	generate_secret "JWT_SECRET" 64 || return 1 2>/dev/null || exit 1
fi
if needs_a_secret "SESSION_SECRET"; then
	generate_secret "SESSION_SECRET" 64 || return 1 2>/dev/null || exit 1
fi
if ! check_env_var "API_KEY_SECRET"; then
	generate_secret "API_KEY_SECRET" 33 || return 1 2>/dev/null || exit 1
fi
check_env_var "NGINX_HOST" || ask_user_input 'Enter your FQDN/Hostname/IP Address (leave blank to use default 'localhost'): ' "NGINX_HOST" "localhost"

# Check for SSL certificate
# If it does not exist, create a self-signed certificate
# If it does exist, inform the user that they can regenerate the certificate by deleting the existing one and re-running the script
if [ -f ./nginx/certs/ssl_certificate.crt ]; then
	echo "SSL Certificate already exists. If you would like to regenerate your certificates, please delete the files in ./nginx/certs/ and re-run this script."
else
	echo "SSL Certificate does not exist, creating self-signed certificate..."
	echo "Be sure your production environment is configured to work with your self-signed certificate."
	echo
	read -rp "Enter the number of days until the certificate expires (leave blank to use default 7): " days
	days=${days:-7}
	echo "Generating certificate (Expires in $days days)..."
	openssl req -newkey rsa:4096 \
				-x509 \
				-sha256 \
				-days $days \
				-nodes \
				-out nginx/certs/ssl_certificate.crt \
				-keyout nginx/certs/ssl_certificate_key.key \
				-subj "/C=US/ST=SelfSigned/L=SelfSigned/O=SelfSigned/OU=SelfSigned"
fi

echo "Done"
echo "learn more about what the script can do, pass the --help flag"