package resources

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/golang/mock/gomock"
	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/aws/aws-sdk-go/aws"                             //nolint:staticcheck
	"github.com/aws/aws-sdk-go/aws/awserr"                      //nolint:staticcheck
	"github.com/aws/aws-sdk-go/aws/credentials"                 //nolint:staticcheck
	"github.com/aws/aws-sdk-go/aws/session"                     //nolint:staticcheck
	"github.com/aws/aws-sdk-go/service/cognitoidentityprovider" //nolint:staticcheck

	"github.com/ekristen/libnuke/pkg/queue"
	"github.com/ekristen/libnuke/pkg/settings"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_cognitoidentityprovideriface"
)

func Test_Mock_CognitoUserPool_List(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	svc := mock_cognitoidentityprovideriface.NewMockCognitoIdentityProviderAPI(gomock.NewController(t))
	lister := &CognitoUserPoolLister{cognitoService: svc}
	pool := &cognitoidentityprovider.UserPoolDescriptionType{Id: aws.String("test-pool-id"), Name: aws.String("test-pool")}
	listInput := &cognitoidentityprovider.ListUserPoolsInput{MaxResults: aws.Int64(50)}
	tagInput := &cognitoidentityprovider.ListTagsForResourceInput{
		ResourceArn: aws.String("arn:aws:cognito-idp:us-east-2:012345678901:userpool/test-pool-id"),
	}
	svc.EXPECT().ListUserPoolsWithContext(ctx, listInput).Return(&cognitoidentityprovider.ListUserPoolsOutput{
		UserPools: []*cognitoidentityprovider.UserPoolDescriptionType{pool},
	}, nil)
	tags := map[string]*string{"test-key": aws.String("test-value")}
	svc.EXPECT().ListTagsForResourceWithContext(ctx, tagInput).Return(&cognitoidentityprovider.ListTagsForResourceOutput{Tags: tags}, nil)
	listed, err := lister.List(ctx, testListerOpts)
	require.NoError(t, err)
	require.Len(t, listed, 1)
	assert.Equal(t, tags, listed[0].(*CognitoUserPool).Tags)
}

func Test_Mock_CognitoUserPool_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_cognitoidentityprovideriface.NewMockCognitoIdentityProviderAPI(ctrl)

	mockSvc.EXPECT().DeleteUserPoolWithContext(gomock.Any(), &cognitoidentityprovider.DeleteUserPoolInput{
		UserPoolId: aws.String("test-pool-id"),
	}).Return(&cognitoidentityprovider.DeleteUserPoolOutput{}, nil)

	s := &settings.Setting{}
	s.Set("DisableDeletionProtection", false)

	pool := &CognitoUserPool{
		svc:      mockSvc,
		settings: s,
		Name:     aws.String("test-pool"),
		ID:       aws.String("test-pool-id"),
		Tags: map[string]*string{
			"test-key": aws.String("test-value"),
		},
	}

	err := pool.Remove(context.TODO())
	a.NoError(err)
}

func Test_Mock_CognitoUserPool_Remove_DeletionProtection(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_cognitoidentityprovideriface.NewMockCognitoIdentityProviderAPI(ctrl)

	mockSvc.EXPECT().DescribeUserPoolWithContext(gomock.Any(), &cognitoidentityprovider.DescribeUserPoolInput{
		UserPoolId: aws.String("test-pool-id"),
	}).Return(&cognitoidentityprovider.DescribeUserPoolOutput{
		UserPool: &cognitoidentityprovider.UserPoolType{
			DeletionProtection: aws.String(cognitoidentityprovider.DeletionProtectionTypeActive),
			UserAttributeUpdateSettings: &cognitoidentityprovider.UserAttributeUpdateSettingsType{
				AttributesRequireVerificationBeforeUpdate: []*string{ptr.String("email")},
			},
			AutoVerifiedAttributes: []*string{ptr.String("email")},
		},
	}, nil)

	mockSvc.EXPECT().UpdateUserPoolWithContext(gomock.Any(), &cognitoidentityprovider.UpdateUserPoolInput{
		UserPoolId:         aws.String("test-pool-id"),
		DeletionProtection: aws.String("INACTIVE"),
		UserAttributeUpdateSettings: &cognitoidentityprovider.UserAttributeUpdateSettingsType{
			AttributesRequireVerificationBeforeUpdate: []*string{ptr.String("email")},
		},
		AutoVerifiedAttributes: []*string{ptr.String("email")},
	}).Return(&cognitoidentityprovider.UpdateUserPoolOutput{}, nil)

	mockSvc.EXPECT().DeleteUserPoolWithContext(gomock.Any(), &cognitoidentityprovider.DeleteUserPoolInput{
		UserPoolId: aws.String("test-pool-id"),
	}).Return(&cognitoidentityprovider.DeleteUserPoolOutput{}, nil)

	s := &settings.Setting{}
	s.Set("DisableDeletionProtection", true)

	pool := &CognitoUserPool{
		svc:      mockSvc,
		settings: s,
		Name:     aws.String("test-pool"),
		ID:       aws.String("test-pool-id"),
		Tags: map[string]*string{
			"test-key": aws.String("test-value"),
		},
	}

	err := pool.Remove(context.TODO())
	a.NoError(err)
}

func Test_Mock_CognitoUserPool_Properties(t *testing.T) {
	a := assert.New(t)

	s := &settings.Setting{}
	s.Set("DisableDeletionProtection", false)

	pool := &CognitoUserPool{
		settings: s,
		Name:     aws.String("test-pool"),
		ID:       aws.String("test-pool-id"),
		Tags: map[string]*string{
			"test-key": aws.String("test-value"),
		},
	}

	a.Equal("test-pool", pool.Properties().Get("Name"))
	a.Equal("test-pool-id", pool.Properties().Get("ID"))
	a.Equal("test-value", pool.Properties().Get("tag:test-key"))
	a.Equal("test-pool", pool.String())
}

func TestCognitoUserPoolRelistIdentity(t *testing.T) {
	item := &queue.Item{Resource: &CognitoUserPool{ID: aws.String("id-a"), Name: aws.String("original")}}
	assert.True(t, item.Equals(&CognitoUserPool{ID: aws.String("id-a"), Name: aws.String("renamed")}))
	assert.False(t, item.Equals(&CognitoUserPool{ID: aws.String("id-b"), Name: aws.String("original")}))
}

func TestCognitoUserPoolRemovalRequests(t *testing.T) {
	type object = map[string]any
	type call struct {
		operation     string
		input, output object
		errorCode     string
	}

	const poolID = "eu-west-1_example"
	byID := object{"UserPoolId": poolID}
	sns := object{"SnsCallerArn": "arn:aws:iam::111111111111:role/sms", "ExternalId": "example", "SnsRegion": "eu-west-1"}
	describe := func(protection string, sms object) call {
		pool := object{
			"DeletionProtection": protection, "SmsConfiguration": sms, "MfaConfiguration": "OPTIONAL",
			"AutoVerifiedAttributes":      []any{"phone_number"},
			"VerificationMessageTemplate": object{"SmsMessage": "Code: {####}"},
			"AdminCreateUserConfig":       object{"AllowAdminCreateUserOnly": true},
		}
		return call{operation: "DescribeUserPool", input: byID, output: object{"UserPool": pool}}
	}
	fail := func(c call, code string) call {
		c.errorCode = code
		return c
	}

	active := describe("ACTIVE", sns)
	direct := describe("ACTIVE", object{"EumsSms": object{"CallerArn": sns["SnsCallerArn"]}})
	update := call{operation: "UpdateUserPool", input: object{
		"UserPoolId": poolID, "DeletionProtection": "INACTIVE",
		"AutoVerifiedAttributes": []any{"phone_number"}, "SmsConfiguration": sns, "MfaConfiguration": "OPTIONAL",
	}}
	withoutRole := call{operation: "UpdateUserPool", input: object{"UserPoolId": poolID, "DeletionProtection": "INACTIVE"}}
	remove := call{operation: "DeleteUserPool", input: byID}
	trust := fail(update, "InvalidSmsRoleTrustRelationshipException")
	publish := fail(update, "InvalidSmsRoleAccessPolicyException")

	for _, tc := range []struct {
		name      string
		calls     []call
		wantError string
		retry     bool
	}{
		{"working SMS role", []call{active, update, remove}, "", false},
		{"invalid trust", []call{active, trust, withoutRole, remove}, "", false},
		{"publish denied", []call{active, publish, withoutRole, remove}, "", false},
		{"direct SMS", []call{direct, withoutRole, remove}, "", false},
		{"describe denied", []call{fail(active, "NotAuthorizedException")}, "NotAuthorizedException", false},
		{"unrelated update error", []call{active, fail(update, "AccessDeniedException")}, "AccessDeniedException", false},
		{"role-free update rejected", []call{active, trust, fail(withoutRole, "InvalidParameterException")}, "InvalidParameterException", false},
		{"delete fails then pool disappears", []call{
			active, publish, withoutRole, fail(remove, "TooManyRequestsException"),
			describe("INACTIVE", sns), fail(remove, "ResourceNotFoundException"),
		}, "TooManyRequestsException", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			expected := make(chan call, len(tc.calls))
			for _, c := range tc.calls {
				expected <- c
			}
			close(expected)
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				op := strings.TrimPrefix(r.Header.Get("X-Amz-Target"), "AWSCognitoIdentityProviderService.")
				c, ok := <-expected
				if !assert.True(t, ok, "unexpected %s", op) {
					http.Error(w, "unexpected request", http.StatusBadRequest)
					return
				}
				assert.Equal(t, c.operation, op)
				var body object
				assert.NoError(t, json.NewDecoder(r.Body).Decode(&body))
				assert.Equal(t, c.input, body)
				w.Header().Set("Content-Type", "application/x-amz-json-1.1")
				if c.errorCode != "" {
					w.WriteHeader(http.StatusBadRequest)
					c.output = object{"__type": c.errorCode}
				}
				if c.output != nil {
					assert.NoError(t, json.NewEncoder(w).Encode(c.output))
				}
			}))
			defer server.Close()

			cfg := aws.NewConfig().WithRegion("eu-west-1").WithEndpoint(server.URL).
				WithMaxRetries(0).WithCredentials(credentials.AnonymousCredentials)
			sess, err := session.NewSession(cfg)
			require.NoError(t, err)
			pool := &CognitoUserPool{
				ID:       aws.String(poolID),
				svc:      cognitoidentityprovider.New(sess),
				settings: &settings.Setting{"DisableDeletionProtection": true},
			}
			ctx := context.Background()
			err = pool.Remove(ctx)
			if tc.wantError == "" {
				require.NoError(t, err)
			} else {
				var cause awserr.Error
				require.ErrorAs(t, err, &cause)
				require.Equal(t, tc.wantError, cause.Code())
			}
			if tc.retry {
				require.NoError(t, pool.Remove(ctx))
			}
			require.Empty(t, expected, "expected SDK calls were never made")
		})
	}
}
